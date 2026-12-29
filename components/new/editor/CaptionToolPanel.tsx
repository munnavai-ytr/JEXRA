'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Minus, Plus, Trash2 } from 'lucide-react';
import type { VideoSpec } from '@/lib/engine';
import {
  CAPTION_COLOR_HEX,
  CAPTION_COLORS,
  CAPTION_POSITIONS,
  CAPTION_SIZES,
  DEFAULT_CAPTION_STYLE,
  parseCaptionStyleId,
  type CaptionColor,
  type CaptionPosition,
  type CaptionSize,
} from '@/lib/render3d/captions';
import {
  formatCaptionTime,
  getCaptionPresetChoices,
  getLineTimingBounds,
  groupCaptionLines,
  nextTimingValue,
  pickCurrentLineIndex,
  planAddAtPlayhead,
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

interface CaptionToolPanelProps {
  tool: CaptionToolId;
  spec: VideoSpec;
  currentTimeSec: number;
  durationSec: number;
  selectedLineIndex: number | null;
  disabled?: boolean;
  showResetNotice: boolean;
  onSelectLine: (lineIndex: number, seekTimeSec: number) => void;
  onApplyOps: (
    ops: CaptionEditOp[],
    summary: string,
    opts?: { showToast?: boolean; coalesceKey?: string }
  ) => void;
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
  disabled = false,
  showResetNotice,
  onSelectLine,
  onApplyOps,
  onNotifyNoRoom,
  onEditingTextChange,
}: CaptionToolPanelProps) {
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
