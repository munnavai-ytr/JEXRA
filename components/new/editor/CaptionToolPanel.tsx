'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Minus, Plus, RotateCcw, Trash2 } from 'lucide-react';
import type { CaptionLook, VideoSpec } from '@/lib/engine';
import {
  CAPTION_ANIMS,
  CAPTION_BOXES,
  CAPTION_COLOR_HEX,
  CAPTION_COLORS,
  CAPTION_FONT_SPECS,
  CAPTION_FONTS,
  CAPTION_OUTLINES,
  CAPTION_POSITIONS,
  CAPTION_SIZES,
  DEFAULT_CAPTION_STYLE,
  parseCaptionStyleId,
  type CaptionAnimId,
  type CaptionBoxId,
  type CaptionColor,
  type CaptionFontId,
  type CaptionOutlineId,
  type CaptionPosition,
  type CaptionSize,
} from '@/lib/render3d/captions';
import {
  CAPTION_ROTATE_MAX,
  CAPTION_ROTATE_MIN,
  dxToSliderValue,
  dyToSliderValue,
  formatCaptionTime,
  formatSignedInt,
  getCaptionPresetChoices,
  getLineTimingBounds,
  groupCaptionLines,
  isCaptionBasicModified,
  nextTimingValue,
  percentToZoom,
  pickCurrentLineIndex,
  planAddAtPlayhead,
  sliderValueToDx,
  sliderValueToDy,
  zoomToPercent,
  type CaptionEditOp,
} from '@/lib/edit';
import type { CaptionToolId } from './CaptionToolBar';

const COLOR_LABELS: Record<CaptionColor, string> = {
  white: 'White',
  yellow: 'Yellow',
  cyan: 'Cyan',
  green: 'Green',
  pink: 'Pink',
  orange: 'Orange',
};

const LIGHT_SWATCHES = new Set<CaptionColor>(['white', 'yellow', 'cyan', 'green']);

const POSITION_LABELS: Record<CaptionPosition, string> = {
  top: 'Top',
  middle: 'Middle',
  lower: 'Lower',
  bottom: 'Bottom',
};

const POSITION_BAR_TOP: Record<CaptionPosition, string> = {
  top: 'top-[18%]',
  middle: 'top-[44%]',
  lower: 'top-[64%]',
  bottom: 'top-[78%]',
};

const ANIM_LABELS: Record<CaptionAnimId, string> = {
  pop: 'Pop',
  fade: 'Fade',
  rise: 'Rise',
  none: 'None',
};

const OUTLINE_LABELS: Record<CaptionOutlineId, string> = {
  none: 'None',
  thin: 'Thin',
  normal: 'Normal',
  thick: 'Thick',
};

const BOX_LABELS: Record<CaptionBoxId, string> = {
  none: 'None',
  dark: 'Dark',
  light: 'Light',
  yellow: 'Yellow',
};

const SLIDER_CLASS =
  'w-full min-h-[44px] bg-transparent cursor-pointer accent-[var(--jx-accent)] disabled:opacity-40 ' +
  '[&::-webkit-slider-runnable-track]:h-1.5 [&::-webkit-slider-runnable-track]:rounded-full [&::-webkit-slider-runnable-track]:bg-[var(--jx-surface-2)] ' +
  '[&::-webkit-slider-thumb]:appearance-none [&::-webkit-slider-thumb]:w-7 [&::-webkit-slider-thumb]:h-7 [&::-webkit-slider-thumb]:rounded-full [&::-webkit-slider-thumb]:bg-[var(--jx-accent)] [&::-webkit-slider-thumb]:border-2 [&::-webkit-slider-thumb]:border-[var(--jx-surface)] [&::-webkit-slider-thumb]:-mt-[11px] ' +
  '[&::-moz-range-track]:h-1.5 [&::-moz-range-track]:rounded-full [&::-moz-range-track]:bg-[var(--jx-surface-2)] ' +
  '[&::-moz-range-thumb]:w-7 [&::-moz-range-thumb]:h-7 [&::-moz-range-thumb]:rounded-full [&::-moz-range-thumb]:bg-[var(--jx-accent)] [&::-moz-range-thumb]:border-2 [&::-moz-range-thumb]:border-[var(--jx-surface)]';

interface CaptionToolPanelProps {
  tool: CaptionToolId;
  spec: VideoSpec;
  currentTimeSec: number;
  durationSec: number;
  selectedLineIndex: number | null;
  hasCaptionAtPlayhead?: boolean;
  disabled?: boolean;
  showResetNotice: boolean;
  onSelectLine: (lineIndex: number, seekTimeSec: number) => void;
  onApplyOps: (
    ops: CaptionEditOp[],
    summary: string,
    opts?: { showToast?: boolean; coalesceKey?: string }
  ) => void;
  onPreviewLook?: (nextLook: CaptionLook) => void;
  onNotifyNoRoom: () => void;
  onEditingTextChange?: (editing: boolean) => void;
}

interface HoldStepButtonProps {
  label: string;
  disabled: boolean;
  direction: -1 | 1;
  onStep: (delta: number) => void;
}

function HoldStepButton({ label, disabled, direction, onStep }: HoldStepButtonProps) {
  const onStepRef = useRef(onStep);
  useEffect(() => {
    onStepRef.current = onStep;
  }, [onStep]);

  const delayTimerRef = useRef<number | null>(null);
  const repeatTimerRef = useRef<number | null>(null);
  const startedAtRef = useRef<number>(0);

  const stop = useCallback(() => {
    if (delayTimerRef.current !== null) {
      window.clearTimeout(delayTimerRef.current);
      delayTimerRef.current = null;
    }
    if (repeatTimerRef.current !== null) {
      window.clearInterval(repeatTimerRef.current);
      repeatTimerRef.current = null;
    }
  }, []);

  useEffect(() => {
    return stop;
  }, [stop]);

  const handlePointerDown = () => {
    if (disabled) return;
    stop();
    startedAtRef.current = Date.now();
    onStepRef.current(direction * 0.1);
    delayTimerRef.current = window.setTimeout(() => {
      delayTimerRef.current = null;
      repeatTimerRef.current = window.setInterval(() => {
        const heldMs = Date.now() - startedAtRef.current;
        const mag = heldMs >= 2000 ? 0.5 : 0.1;
        onStepRef.current(direction * mag);
      }, 120);
    }, 400);
  };

  return (
    <button
      type="button"
      disabled={disabled}
      aria-label={label}
      onPointerDown={handlePointerDown}
      onPointerUp={stop}
      onPointerCancel={stop}
      onPointerLeave={stop}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          if (!disabled) onStepRef.current(direction * 0.1);
        }
      }}
      className="w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[var(--jx-text)] flex items-center justify-center disabled:opacity-35 jx-press select-none touch-none focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
    >
      {direction < 0 ? (
        <Minus className="w-4 h-4" strokeWidth={2} />
      ) : (
        <Plus className="w-4 h-4" strokeWidth={2} />
      )}
    </button>
  );
}

export function CaptionToolPanel({
  tool,
  spec,
  currentTimeSec,
  durationSec,
  selectedLineIndex,
  hasCaptionAtPlayhead = true,
  disabled = false,
  showResetNotice,
  onSelectLine,
  onApplyOps,
  onPreviewLook,
  onNotifyNoRoom,
  onEditingTextChange,
}: CaptionToolPanelProps) {
  const [basicTab, setBasicTab] = useState<'position' | 'zoom' | 'rotate'>('position');
  const currentLook = spec.captions.look;
  const activeFont: CaptionFontId = currentLook?.font ?? 'standard';
  const activeAnim: CaptionAnimId = currentLook?.anim ?? 'pop';
  const activeBox: CaptionBoxId = currentLook?.box ?? 'none';
  const lines = useMemo(() => groupCaptionLines(spec.captions.words), [spec.captions.words]);
  const presetChoices = useMemo(() => getCaptionPresetChoices(), []);
  const currentStyle = useMemo(
    () => parseCaptionStyleId(spec.captions.stylePreset) ?? DEFAULT_CAPTION_STYLE,
    [spec.captions.stylePreset]
  );
  const currentPresetKey = useMemo(() => {
    const raw = (spec.captions.stylePreset ?? 'default').trim().toLowerCase();
    return presetChoices.some((p) => p.key === raw) ? raw : 'default';
  }, [presetChoices, spec.captions.stylePreset]);

  const resolvedLineIndex = useMemo(() => {
    if (lines.length === 0) return null;
    if (selectedLineIndex !== null && lines[selectedLineIndex]) return selectedLineIndex;
    return pickCurrentLineIndex(lines, currentTimeSec);
  }, [lines, selectedLineIndex, currentTimeSec]);

  const activeLine = resolvedLineIndex !== null ? lines[resolvedLineIndex] ?? null : null;

  const lineKey = activeLine ? `${activeLine.index}:${activeLine.text}` : 'none';
  const [draftState, setDraftState] = useState<{ key: string; value: string }>({
    key: lineKey,
    value: activeLine?.text ?? '',
  });
  const [addText, setAddText] = useState('');

  const editValue = draftState.key === lineKey ? draftState.value : (activeLine?.text ?? '');

  const commitLineText = useCallback(() => {
    if (!activeLine || disabled) return;
    const trimmed = editValue.replace(/\s+/g, ' ').trim();
    if (!trimmed || trimmed === activeLine.text) return;
    onApplyOps(
      [{ op: 'replace', lineIndex: activeLine.index, text: trimmed }],
      'Edit caption text',
      { showToast: false, coalesceKey: `cap_edit_${activeLine.index}` }
    );
  }, [activeLine, disabled, editValue, onApplyOps]);

  const handleAddLine = useCallback(() => {
    if (disabled) return;
    const trimmed = addText.replace(/\s+/g, ' ').trim();
    if (!trimmed) return;
    const slot = planAddAtPlayhead(lines, currentTimeSec, durationSec);
    if (!slot) {
      onNotifyNoRoom();
      return;
    }
    onApplyOps(
      [{ op: 'add', t0: slot.t0, t1: slot.t1, text: trimmed }],
      'Added caption',
      { showToast: true }
    );
    setAddText('');
  }, [disabled, addText, lines, currentTimeSec, durationSec, onNotifyNoRoom, onApplyOps]);

  const handleDeleteLine = useCallback(() => {
    if (!activeLine || disabled) return;
    const nextIdx = Math.max(0, activeLine.index - 1);
    onApplyOps(
      [{ op: 'remove', lineIndex: activeLine.index }],
      'Deleted caption',
      { showToast: true }
    );
    const fallbackLine = lines[nextIdx] && nextIdx !== activeLine.index ? lines[nextIdx] : undefined;
    if (fallbackLine) {
      onSelectLine(Math.min(nextIdx, Math.max(0, lines.length - 2)), fallbackLine.t0);
    }
  }, [activeLine, disabled, lines, onApplyOps, onSelectLine]);

  const bounds = useMemo(() => {
    if (!activeLine) return null;
    return getLineTimingBounds(lines, activeLine.index, durationSec);
  }, [activeLine, lines, durationSec]);

  const stepStart = useCallback(
    (delta: number) => {
      if (!activeLine || !bounds || disabled) return;
      const nextT0 = nextTimingValue(activeLine.t0, delta, bounds.minStart, bounds.maxStart);
      if (Math.abs(nextT0 - activeLine.t0) < 0.001) return;
      onApplyOps(
        [{ op: 'retime', lineIndex: activeLine.index, t0: nextT0, t1: activeLine.t1 }],
        'Edit caption timing',
        { showToast: false, coalesceKey: `cap_time_${activeLine.index}` }
      );
    },
    [activeLine, bounds, disabled, onApplyOps]
  );

  const stepEnd = useCallback(
    (delta: number) => {
      if (!activeLine || !bounds || disabled) return;
      const nextT1 = nextTimingValue(activeLine.t1, delta, bounds.minEnd, bounds.maxEnd);
      if (Math.abs(nextT1 - activeLine.t1) < 0.001) return;
      onApplyOps(
        [{ op: 'retime', lineIndex: activeLine.index, t0: activeLine.t0, t1: nextT1 }],
        'Edit caption timing',
        { showToast: false, coalesceKey: `cap_time_${activeLine.index}` }
      );
    },
    [activeLine, bounds, disabled, onApplyOps]
  );

  const hasPrev = activeLine !== null && activeLine.index > 0;
  const hasNext = activeLine !== null && activeLine.index < lines.length - 1;

  return (
    <div
      role="region"
      aria-label="Caption settings"
      className="shrink-0 bg-[var(--jx-surface)] border-t border-[var(--jx-border)] px-3.5 py-2.5 overflow-y-auto max-h-[232px] space-y-2.5"
    >
      {/* Current line summary */}
      <div className="flex items-center justify-between gap-2 min-w-0">
        {activeLine ? (
          <p className="text-[11.5px] text-[var(--jx-text-3)] truncate tabular-nums">
            <span className="text-[var(--jx-text-2)]">{activeLine.text}</span>
            <span>
              {' · '}
              {formatCaptionTime(activeLine.t0)}
              {' – '}
              {formatCaptionTime(activeLine.t1)}
            </span>
          </p>
        ) : (
          <p className="text-[11.5px] text-[var(--jx-text-3)]">No caption lines yet</p>
        )}
      </div>

      {tool === 'edit' && (
        <div className="space-y-2">
          {activeLine && (
            <>
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={editValue}
                  disabled={disabled}
                  aria-label="Selected caption text"
                  enterKeyHint="done"
                  onFocus={() => onEditingTextChange?.(true)}
                  onChange={(e) => setDraftState({ key: lineKey, value: e.target.value })}
                  onBlur={() => {
                    onEditingTextChange?.(false);
                    commitLineText();
                  }}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      (e.currentTarget as HTMLInputElement).blur();
                    }
                  }}
                  className="flex-1 min-w-0 min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[14px] text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                />
                <button
                  type="button"
                  disabled={disabled}
                  onClick={handleDeleteLine}
                  aria-label="Delete line"
                  className="shrink-0 w-11 h-11 min-w-[44px] min-h-[44px] rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-red-500 flex items-center justify-center disabled:opacity-40 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                >
                  <Trash2 className="w-4 h-4" strokeWidth={1.75} />
                </button>
              </div>

              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={disabled || !hasPrev}
                  onClick={() => {
                    if (!hasPrev || !activeLine) return;
                    const target = lines[activeLine.index - 1];
                    if (target) onSelectLine(target.index, target.t0);
                  }}
                  className="flex-1 min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[12.5px] font-medium text-[var(--jx-text)] inline-flex items-center justify-center gap-1 disabled:opacity-35 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                >
                  <ChevronLeft className="w-4 h-4" strokeWidth={1.75} />
                  <span>Previous line</span>
                </button>
                <button
                  type="button"
                  disabled={disabled || !hasNext}
                  onClick={() => {
                    if (!hasNext || !activeLine) return;
                    const target = lines[activeLine.index + 1];
                    if (target) onSelectLine(target.index, target.t0);
                  }}
                  className="flex-1 min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[12.5px] font-medium text-[var(--jx-text)] inline-flex items-center justify-center gap-1 disabled:opacity-35 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
                >
                  <span>Next line</span>
                  <ChevronRight className="w-4 h-4" strokeWidth={1.75} />
                </button>
              </div>
            </>
          )}

          <div className="flex items-center gap-2">
            <input
              type="text"
              value={addText}
              disabled={disabled}
              placeholder="Add text at playhead"
              aria-label="Add caption text"
              enterKeyHint="done"
              onFocus={() => onEditingTextChange?.(true)}
              onBlur={() => onEditingTextChange?.(false)}
              onChange={(e) => setAddText(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') {
                  e.preventDefault();
                  handleAddLine();
                }
              }}
              className="flex-1 min-w-0 min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[13.5px] text-[var(--jx-text)] placeholder:text-[var(--jx-text-3)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            />
            <button
              type="button"
              disabled={disabled || !addText.trim()}
              onClick={handleAddLine}
              className="shrink-0 min-h-[44px] px-4 rounded-xl bg-[var(--jx-accent)] text-[var(--jx-on-accent)] text-[13px] font-semibold disabled:opacity-40 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
            >
              Add
            </button>
          </div>

          {showResetNotice && (
            <p className="text-[11px] text-[var(--jx-text-3)] leading-snug">
              If you re-sync or regenerate the voice later, manual caption edits may reset.
            </p>
          )}
        </div>
      )}

      {tool === 'style' && (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-2">
            {presetChoices.map((preset) => {
              const selected = currentPresetKey === preset.key;
              return (
                <button
                  key={preset.key}
                  type="button"
                  disabled={disabled}
                  aria-pressed={selected}
                  onClick={() =>
                    onApplyOps([{ op: 'style', preset: preset.key }], 'Caption style', {
                      showToast: false,
                      coalesceKey: 'cap_style',
                    })
                  }
                  className={`min-h-[44px] px-4 rounded-xl border text-[13px] font-medium disabled:opacity-40 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                    selected
                      ? 'bg-[var(--jx-accent)] text-[var(--jx-on-accent)] border-[var(--jx-accent)]'
                      : 'bg-[var(--jx-surface-2)] text-[var(--jx-text)] border-[var(--jx-border)]'
                  }`}
                >
                  {preset.label}
                </button>
              );
            })}
          </div>
          <p className="text-[11px] text-[var(--jx-text-3)]">Applies to all captions</p>
        </div>
      )}

      {tool === 'font' && (
        <div className="space-y-2">
          <div className="grid grid-cols-4 gap-2">
            {CAPTION_FONTS.map((fontId: CaptionFontId) => {
              const fontSpec = CAPTION_FONT_SPECS[fontId];
              const selected = activeFont === fontId;
              return (
                <button
                  key={fontId}
                  type="button"
                  disabled={disabled}
                  aria-pressed={selected}
                  onClick={() =>
                    onApplyOps([{ op: 'set_look', patch: { font: fontId } }], 'Caption font', {
                      showToast: false,
                      coalesceKey: 'caption-look',
                    })
                  }
                  className={`min-h-[60px] py-2 px-1.5 rounded-xl border flex flex-col items-center justify-center gap-1 disabled:opacity-40 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                    selected
                      ? 'bg-[var(--jx-surface-2)] text-[var(--jx-text)] border-[var(--jx-accent)]'
                      : 'bg-[var(--jx-surface-2)] text-[var(--jx-text-2)] border-[var(--jx-border)]'
                  }`}
                >
                  <span
                    className="text-[15px] leading-none text-[var(--jx-text)]"
                    style={{
                      fontFamily: fontSpec.fontFamily,
                      fontWeight: fontSpec.fontWeight,
                    }}
                  >
                    Aa আ
                  </span>
                  <span className="text-[11px] font-medium leading-none">
                    {fontSpec.label}
                  </span>
                </button>
              );
            })}
          </div>
          <p className="text-[11px] text-[var(--jx-text-3)]">Applies to all captions</p>
        </div>
      )}

      {tool === 'anim' && (
        <div className="space-y-2">
          <div className="grid grid-cols-4 gap-2">
            {CAPTION_ANIMS.map((animId: CaptionAnimId) => {
              const selected = activeAnim === animId;
              return (
                <button
                  key={animId}
                  type="button"
                  disabled={disabled}
                  aria-pressed={selected}
                  onClick={() =>
                    onApplyOps([{ op: 'set_look', patch: { anim: animId } }], 'Caption animation', {
                      showToast: false,
                      coalesceKey: 'caption-look',
                    })
                  }
                  className={`min-h-[44px] rounded-xl border text-[13px] font-medium disabled:opacity-40 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                    selected
                      ? 'bg-[var(--jx-accent)] text-[var(--jx-on-accent)] border-[var(--jx-accent)]'
                      : 'bg-[var(--jx-surface-2)] text-[var(--jx-text)] border-[var(--jx-border)]'
                  }`}
                >
                  {ANIM_LABELS[animId]}
                </button>
              );
            })}
          </div>
          <p className="text-[11px] text-[var(--jx-text-3)]">
            Plays when each word appears · Applies to all captions
          </p>
        </div>
      )}

      {tool === 'size' && (
        <div className="space-y-2">
          <div className="grid grid-cols-4 gap-2">
            {CAPTION_SIZES.map((size: CaptionSize) => {
              const selected = currentStyle.size === size;
              return (
                <button
                  key={size}
                  type="button"
                  disabled={disabled}
                  aria-pressed={selected}
                  onClick={() =>
                    onApplyOps([{ op: 'style', style: { size } }], 'Caption size', {
                      showToast: false,
                      coalesceKey: 'cap_size',
                    })
                  }
                  className={`min-h-[44px] rounded-xl border text-[13px] font-semibold disabled:opacity-40 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                    selected
                      ? 'bg-[var(--jx-accent)] text-[var(--jx-on-accent)] border-[var(--jx-accent)]'
                      : 'bg-[var(--jx-surface-2)] text-[var(--jx-text)] border-[var(--jx-border)]'
                  }`}
                >
                  {size.toUpperCase()}
                </button>
              );
            })}
          </div>
          <p className="text-[11px] text-[var(--jx-text-3)]">Applies to all captions</p>
        </div>
      )}

      {tool === 'colour' && (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            {CAPTION_COLORS.map((color: CaptionColor) => {
              const selected = currentStyle.color === color;
              const hex = CAPTION_COLOR_HEX[color];
              const isLight = LIGHT_SWATCHES.has(color);
              return (
                <button
                  key={color}
                  type="button"
                  disabled={disabled}
                  aria-label={COLOR_LABELS[color]}
                  aria-pressed={selected}
                  onClick={() =>
                    onApplyOps([{ op: 'style', style: { color } }], 'Caption colour', {
                      showToast: false,
                      coalesceKey: 'cap_colour',
                    })
                  }
                  style={{ backgroundColor: hex }}
                  className={`w-11 h-11 min-w-[44px] min-h-[44px] rounded-full border-2 flex items-center justify-center disabled:opacity-40 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--jx-surface)] ${
                    selected ? 'border-[var(--jx-accent)]' : 'border-[var(--jx-border)]'
                  }`}
                >
                  {selected && (
                    <Check
                      className={`w-5 h-5 ${isLight ? 'text-[#0b0b10]' : 'text-white'}`}
                      strokeWidth={2.5}
                    />
                  )}
                </button>
              );
            })}
          </div>
          <p className="text-[11px] text-[var(--jx-text-3)]">Applies to all captions</p>
        </div>
      )}

      {tool === 'position' && (
        <div className="space-y-2">
          <div className="grid grid-cols-4 gap-2">
            {CAPTION_POSITIONS.map((position: CaptionPosition) => {
              const selected = currentStyle.position === position;
              return (
                <button
                  key={position}
                  type="button"
                  disabled={disabled}
                  aria-pressed={selected}
                  onClick={() =>
                    onApplyOps([{ op: 'style', style: { position } }], 'Caption position', {
                      showToast: false,
                      coalesceKey: 'cap_position',
                    })
                  }
                  className={`min-h-[60px] py-2 px-1.5 rounded-xl border flex flex-col items-center justify-center gap-1.5 disabled:opacity-40 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                    selected
                      ? 'bg-[var(--jx-surface-2)] text-[var(--jx-text)] border-[var(--jx-accent)]'
                      : 'bg-[var(--jx-surface-2)] text-[var(--jx-text-2)] border-[var(--jx-border)]'
                  }`}
                >
                  <div
                    aria-hidden="true"
                    className="relative w-5 h-8 rounded-[4px] border border-[var(--jx-border)] bg-[var(--jx-page)]"
                  >
                    <div
                      className={`absolute inset-x-1 h-1 rounded-full ${POSITION_BAR_TOP[position]} ${
                        selected ? 'bg-[var(--jx-accent)]' : 'bg-[var(--jx-text-3)]'
                      }`}
                    />
                  </div>
                  <span className="text-[11.5px] font-medium leading-none">
                    {POSITION_LABELS[position]}
                  </span>
                </button>
              );
            })}
          </div>
          <p className="text-[11px] text-[var(--jx-text-3)]">Applies to all captions</p>
        </div>
      )}

      {tool === 'outline' && (() => {
        const effectiveOutline: CaptionOutlineId =
          currentLook?.outline ??
          ((activeBox === 'light' || activeBox === 'yellow') && currentStyle.color === 'white'
            ? 'none'
            : 'normal');
        return (
          <div className="space-y-2">
            <div className="space-y-1">
              <p className="text-[11px] font-medium text-[var(--jx-text-3)]">Outline</p>
              <div className="grid grid-cols-4 gap-2">
                {CAPTION_OUTLINES.map((outlineId: CaptionOutlineId) => {
                  const selected = effectiveOutline === outlineId;
                  return (
                    <button
                      key={outlineId}
                      type="button"
                      disabled={disabled}
                      aria-pressed={selected}
                      onClick={() =>
                        onApplyOps(
                          [{ op: 'set_look', patch: { outline: outlineId } }],
                          'Caption outline',
                          { showToast: false, coalesceKey: 'caption-look' }
                        )
                      }
                      className={`min-h-[44px] rounded-xl border text-[12.5px] font-medium disabled:opacity-40 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                        selected
                          ? 'bg-[var(--jx-accent)] text-[var(--jx-on-accent)] border-[var(--jx-accent)]'
                          : 'bg-[var(--jx-surface-2)] text-[var(--jx-text)] border-[var(--jx-border)]'
                      }`}
                    >
                      {OUTLINE_LABELS[outlineId]}
                    </button>
                  );
                })}
              </div>
            </div>

            <div className="space-y-1">
              <p className="text-[11px] font-medium text-[var(--jx-text-3)]">Box</p>
              <div className="grid grid-cols-4 gap-2">
                {CAPTION_BOXES.map((boxId: CaptionBoxId) => {
                  const selected = activeBox === boxId;
                  const dotColor =
                    boxId === 'dark'
                      ? '#18181b'
                      : boxId === 'light'
                        ? '#ffffff'
                        : boxId === 'yellow'
                          ? '#fde047'
                          : null;
                  return (
                    <button
                      key={boxId}
                      type="button"
                      disabled={disabled}
                      aria-pressed={selected}
                      onClick={() =>
                        onApplyOps(
                          [{ op: 'set_look', patch: { box: boxId } }],
                          'Caption box',
                          { showToast: false, coalesceKey: 'caption-look' }
                        )
                      }
                      className={`min-h-[44px] px-2 rounded-xl border text-[12.5px] font-medium inline-flex items-center justify-center gap-1.5 disabled:opacity-40 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                        selected
                          ? 'bg-[var(--jx-surface-2)] text-[var(--jx-text)] border-[var(--jx-accent)]'
                          : 'bg-[var(--jx-surface-2)] text-[var(--jx-text-2)] border-[var(--jx-border)]'
                      }`}
                    >
                      {dotColor ? (
                        <span
                          aria-hidden="true"
                          style={{ backgroundColor: dotColor }}
                          className="w-3.5 h-3.5 rounded-full border border-[var(--jx-border)] shrink-0"
                        />
                      ) : (
                        <span
                          aria-hidden="true"
                          className="w-3.5 h-3.5 rounded-full border border-dashed border-[var(--jx-text-3)] shrink-0"
                        />
                      )}
                      <span>{BOX_LABELS[boxId]}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            <p className="text-[11px] text-[var(--jx-text-3)]">Applies to all captions</p>
          </div>
        );
      })()}

      {tool === 'basic' && (() => {
        const dx = currentLook?.dx ?? 0;
        const dy = currentLook?.dy ?? 0;
        const zoom = currentLook?.zoom ?? 1;
        const rotate = Math.round(currentLook?.rotate ?? 0);
        const xSlider = dxToSliderValue(dx);
        const ySlider = dyToSliderValue(dy);
        const zoomPct = zoomToPercent(zoom);
        const modified = isCaptionBasicModified(currentLook);

        const buildPatchLook = (patch: Partial<CaptionLook>): CaptionLook => ({
          ...(currentLook ?? {}),
          ...patch,
        });

        const commitPatch = (patch: Partial<CaptionLook>) => {
          onApplyOps(
            [
              {
                op: 'set_look',
                patch: {
                  dx: patch.dx ?? dx,
                  dy: patch.dy ?? dy,
                  zoom: patch.zoom ?? zoom,
                  rotate: patch.rotate ?? rotate,
                },
              },
            ],
            'Caption position',
            { showToast: false, coalesceKey: 'caption-look' }
          );
        };

        return (
          <div className="space-y-2">
            <div className="grid grid-cols-3 gap-1.5" role="tablist" aria-label="Basic adjustments">
              {(
                [
                  { id: 'position', label: 'Position' },
                  { id: 'zoom', label: 'Zoom' },
                  { id: 'rotate', label: 'Rotate' },
                ] as const
              ).map((tab) => {
                const selected = basicTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={selected}
                    disabled={disabled}
                    onClick={() => setBasicTab(tab.id)}
                    className={`min-h-[44px] rounded-xl border text-[12.5px] font-medium disabled:opacity-40 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)] ${
                      selected
                        ? 'bg-[var(--jx-accent)] text-[var(--jx-on-accent)] border-[var(--jx-accent)]'
                        : 'bg-[var(--jx-surface-2)] text-[var(--jx-text-2)] border-[var(--jx-border)]'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {basicTab === 'position' && (
              <div className="space-y-1">
                <div className="flex items-center gap-2.5 min-h-[44px]">
                  <span className="w-6 text-[12.5px] font-medium text-[var(--jx-text-2)]">X</span>
                  <input
                    type="range"
                    min={-100}
                    max={100}
                    step={1}
                    value={xSlider}
                    disabled={disabled}
                    aria-label="Horizontal position"
                    onChange={(e) => {
                      const nextDx = sliderValueToDx(Number(e.target.value));
                      onPreviewLook?.(buildPatchLook({ dx: nextDx }));
                    }}
                    onPointerUp={(e) => commitPatch({ dx: sliderValueToDx(Number(e.currentTarget.value)) })}
                    onTouchEnd={(e) => commitPatch({ dx: sliderValueToDx(Number(e.currentTarget.value)) })}
                    onKeyUp={(e) => commitPatch({ dx: sliderValueToDx(Number(e.currentTarget.value)) })}
                    className={`flex-1 min-w-0 ${SLIDER_CLASS}`}
                  />
                  <span className="w-11 text-right text-[15px] font-semibold text-[var(--jx-text)] tabular-nums">
                    {formatSignedInt(xSlider)}
                  </span>
                </div>

                <div className="flex items-center gap-2.5 min-h-[44px]">
                  <span className="w-6 text-[12.5px] font-medium text-[var(--jx-text-2)]">Y</span>
                  <input
                    type="range"
                    min={-100}
                    max={100}
                    step={1}
                    value={ySlider}
                    disabled={disabled}
                    aria-label="Vertical position"
                    onChange={(e) => {
                      const nextDy = sliderValueToDy(Number(e.target.value));
                      onPreviewLook?.(buildPatchLook({ dy: nextDy }));
                    }}
                    onPointerUp={(e) => commitPatch({ dy: sliderValueToDy(Number(e.currentTarget.value)) })}
                    onTouchEnd={(e) => commitPatch({ dy: sliderValueToDy(Number(e.currentTarget.value)) })}
                    onKeyUp={(e) => commitPatch({ dy: sliderValueToDy(Number(e.currentTarget.value)) })}
                    className={`flex-1 min-w-0 ${SLIDER_CLASS}`}
                  />
                  <span className="w-11 text-right text-[15px] font-semibold text-[var(--jx-text)] tabular-nums">
                    {formatSignedInt(ySlider)}
                  </span>
                </div>
              </div>
            )}

            {basicTab === 'zoom' && (
              <div className="space-y-1">
                <div className="flex items-center gap-3 min-h-[44px]">
                  <div className="relative flex-1 min-w-0">
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute top-[15px] left-[calc(14px+(100%-28px)*0.3333)] w-0.5 h-3.5 -translate-x-1/2 rounded-full bg-[var(--jx-text-3)]"
                    />
                    <input
                      type="range"
                      min={50}
                      max={200}
                      step={1}
                      value={zoomPct}
                      disabled={disabled}
                      aria-label="Caption zoom"
                      onChange={(e) => {
                        const nextZoom = percentToZoom(Number(e.target.value));
                        onPreviewLook?.(buildPatchLook({ zoom: nextZoom }));
                      }}
                      onPointerUp={(e) => commitPatch({ zoom: percentToZoom(Number(e.currentTarget.value)) })}
                      onTouchEnd={(e) => commitPatch({ zoom: percentToZoom(Number(e.currentTarget.value)) })}
                      onKeyUp={(e) => commitPatch({ zoom: percentToZoom(Number(e.currentTarget.value)) })}
                      className={SLIDER_CLASS}
                    />
                  </div>
                  <span className="w-14 text-right text-[18px] font-semibold text-[var(--jx-text)] tabular-nums">
                    {zoomPct}%
                  </span>
                </div>
                <div className="flex items-center justify-between text-[11px] text-[var(--jx-text-3)] tabular-nums pr-16">
                  <span>50%</span>
                  <span className="pr-[18%]">100%</span>
                  <span>200%</span>
                </div>
              </div>
            )}

            {basicTab === 'rotate' && (
              <div className="space-y-1">
                <div className="flex items-center gap-3 min-h-[44px]">
                  <div className="relative flex-1 min-w-0">
                    <div
                      aria-hidden="true"
                      className="pointer-events-none absolute top-[15px] left-[calc(14px+(100%-28px)*0.5)] w-0.5 h-3.5 -translate-x-1/2 rounded-full bg-[var(--jx-text-3)]"
                    />
                    <input
                      type="range"
                      min={CAPTION_ROTATE_MIN}
                      max={CAPTION_ROTATE_MAX}
                      step={1}
                      value={rotate}
                      disabled={disabled}
                      aria-label="Caption rotation"
                      onChange={(e) => {
                        const nextRotate = Number(e.target.value);
                        onPreviewLook?.(buildPatchLook({ rotate: nextRotate }));
                      }}
                      onPointerUp={(e) => commitPatch({ rotate: Number(e.currentTarget.value) })}
                      onTouchEnd={(e) => commitPatch({ rotate: Number(e.currentTarget.value) })}
                      onKeyUp={(e) => commitPatch({ rotate: Number(e.currentTarget.value) })}
                      className={SLIDER_CLASS}
                    />
                  </div>
                  <span className="w-12 text-right text-[18px] font-semibold text-[var(--jx-text)] tabular-nums">
                    {rotate}°
                  </span>
                </div>
                <div className="flex items-center justify-between text-[11px] text-[var(--jx-text-3)] tabular-nums pr-14">
                  <span>-45°</span>
                  <span>0°</span>
                  <span>+45°</span>
                </div>
              </div>
            )}

            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                disabled={disabled || !modified}
                onClick={() =>
                  onApplyOps(
                    [{ op: 'set_look', reset: ['basic'] }],
                    'Reset caption position',
                    { showToast: false, coalesceKey: 'caption-look' }
                  )
                }
                className="min-h-[44px] px-3 rounded-xl bg-[var(--jx-surface-2)] border border-[var(--jx-border)] text-[12.5px] font-medium text-[var(--jx-text)] inline-flex items-center gap-1.5 disabled:opacity-40 jx-press focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--jx-accent)]"
              >
                <RotateCcw className="w-3.5 h-3.5" strokeWidth={2} />
                <span>Reset</span>
              </button>
              <p className="text-[11px] text-[var(--jx-text-3)] text-right">
                {hasCaptionAtPlayhead ? 'Applies to all captions' : 'Move the playhead to a caption'}
              </p>
            </div>
          </div>
        );
      })()}

      {tool === 'timing' && (
        <div className="space-y-2">
          {activeLine && bounds ? (
            <>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[12.5px] font-medium text-[var(--jx-text-2)] min-w-[44px]">
                  Start
                </span>
                <div className="flex items-center gap-2">
                  <HoldStepButton
                    label="Move start earlier"
                    direction={-1}
                    disabled={disabled || activeLine.t0 <= bounds.minStart + 0.005}
                    onStep={stepStart}
                  />
                  <span className="min-w-[58px] text-center text-[15px] font-semibold text-[var(--jx-text)] tabular-nums">
                    {formatCaptionTime(activeLine.t0)}
                  </span>
                  <HoldStepButton
                    label="Move start later"
                    direction={1}
                    disabled={disabled || activeLine.t0 >= bounds.maxStart - 0.005}
                    onStep={stepStart}
                  />
                </div>
              </div>

              <div className="flex items-center justify-between gap-2">
                <span className="text-[12.5px] font-medium text-[var(--jx-text-2)] min-w-[44px]">
                  End
                </span>
                <div className="flex items-center gap-2">
                  <HoldStepButton
                    label="Move end earlier"
                    direction={-1}
                    disabled={disabled || activeLine.t1 <= bounds.minEnd + 0.005}
                    onStep={stepEnd}
                  />
                  <span className="min-w-[58px] text-center text-[15px] font-semibold text-[var(--jx-text)] tabular-nums">
                    {formatCaptionTime(activeLine.t1)}
                  </span>
                  <HoldStepButton
                    label="Move end later"
                    direction={1}
                    disabled={disabled || activeLine.t1 >= bounds.maxEnd - 0.005}
                    onStep={stepEnd}
                  />
                </div>
              </div>
            </>
          ) : (
            <p className="text-[12.5px] text-[var(--jx-text-3)] py-2">
              Add a caption line first to adjust timing.
            </p>
          )}
        </div>
      )}
    </div>
  );
}
